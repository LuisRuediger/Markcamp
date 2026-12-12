package com.markcamp.backend.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import com.markcamp.backend.LogLines;
import com.markcamp.backend.PostgresTestContainer;
import com.markcamp.backend.TestTokens;

import tools.jackson.databind.JsonNode;

/**
 * The request id, the access line and the MDC (ADR 0009, rules 3, 4 and 6), through the whole filter chain.
 * <p>
 * No MockMvc printing: on failure it prints the Authorization header into the captured output.
 */
@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@ExtendWith(OutputCaptureExtension.class)
class StructuredLoggingTest implements PostgresTestContainer {

	@TestBean(methodName = "com.markcamp.backend.TestTokens#jwtDecoder")
	JwtDecoder jwtDecoder;

	@Autowired
	MockMvc mockMvc;

	@Autowired
	JdbcClient jdbcClient;

	@Test
	void everyResponseCarriesItsOwnServerGeneratedRequestIdIncluding401() throws Exception {
		String first = requestId(perform(get("/api/me"), newSubject()));
		String second = requestId(perform(get("/api/me"), newSubject()));
		MockHttpServletResponse unauthenticated = this.mockMvc.perform(get("/api/me")).andReturn().getResponse();

		assertThat(unauthenticated.getStatus()).isEqualTo(401);
		String third = requestId(unauthenticated);
		assertThat(List.of(first, second, third)).doesNotHaveDuplicates();
	}

	@Test
	void incomingRequestIdIsNeverUsedNorLogged(CapturedOutput output) throws Exception {
		MockHttpServletResponse response = perform(get("/api/me").header("X-Request-Id", "injected-value"),
				newSubject());

		assertThat(requestId(response)).isNotEqualTo("injected-value");
		assertThat(output.getAll()).doesNotContain("injected-value");
	}

	@Test
	void accessLineHasMethodPathWithoutQueryStatusDurationRequestIdAndUser(CapturedOutput output) throws Exception {
		String subject = newSubject();
		MockHttpServletResponse response = perform(get("/api/me?x=1"), subject);

		JsonNode line = singleAccessLine(output, requestId(response));
		assertThat(LogLines.field(line, "log.level")).isEqualTo("INFO");
		assertThat(LogLines.field(line, "http.request.method")).isEqualTo("GET");
		assertThat(LogLines.field(line, "url.path")).isEqualTo("/api/me");
		assertThat(LogLines.field(line, "http.response.status_code")).isEqualTo("200");
		assertThat(line.get("http").get("response").get("status_code").isInt()).isTrue();
		assertThat(line.get("event").get("duration").isIntegralNumber()).isTrue();
		assertThat(line.get("event").get("duration").asLong()).isPositive();
		assertThat(LogLines.field(line, "user.id")).isEqualTo(userId(subject).toString());
		assertThat(output.getAll()).doesNotContain("x=1");
	}

	// MockMvc runs both requests on this thread, as a servlet container may run two requests on one pooled thread.
	@Test
	void mdcIsCleanBetweenRequestsOnTheSameThread(CapturedOutput output) throws Exception {
		String authenticated = requestId(perform(get("/api/me"), newSubject()));
		String anonymous = requestId(this.mockMvc.perform(get("/api/me")).andReturn().getResponse());

		assertThat(anonymous).isNotEqualTo(authenticated);
		List<JsonNode> lines = LogLines.where(LogLines.of(output), "http.request.id", anonymous);
		assertThat(lines).isNotEmpty().allSatisfy((line) -> assertThat(LogLines.field(line, "user.id")).isNull());
	}

	// Whatever was left in the MDC outside a request the filter wraps: a stale user.id would name the wrong user.
	@Test
	void requestStartsWithAnEmptyMdc(CapturedOutput output) throws Exception {
		MDC.put("user.id", UUID.randomUUID().toString());
		MDC.put("http.request.id", "stale");
		try {
			int start = output.getOut().length();
			String requestId = requestId(this.mockMvc.perform(get("/api/me")).andReturn().getResponse());

			// This thread's lines from the request: MockMvc runs it here.
			List<JsonNode> lines = LogLines.where(LogLines.parseEach(output.getOut().substring(start)),
					"process.thread.name", Thread.currentThread().getName());
			assertThat(lines).isNotEmpty().allSatisfy((line) -> {
				assertThat(LogLines.field(line, "http.request.id")).isEqualTo(requestId);
				assertThat(LogLines.field(line, "user.id")).isNull();
			});
		}
		finally {
			MDC.clear();
		}
	}

	@Test
	void userProvisionedHasTheInternalIdAndProviderButNotTheSubject(CapturedOutput output) throws Exception {
		String subject = newSubject();
		MockHttpServletResponse response = perform(get("/api/me"), subject);

		List<JsonNode> provisioned = LogLines.where(LogLines.withMessage(output, "User provisioned"), "user.id",
				userId(subject));
		assertThat(provisioned).singleElement().satisfies((line) -> {
			assertThat(LogLines.field(line, "log.level")).isEqualTo("INFO");
			assertThat(LogLines.field(line, "markcamp.auth.provider")).isEqualTo("FIREBASE");
			assertThat(LogLines.field(line, "http.request.id")).isEqualTo(requestId(response));
		});
		assertThat(output.getAll()).doesNotContain(subject);
	}

	private JsonNode singleAccessLine(CapturedOutput output, String requestId) {
		List<JsonNode> lines = LogLines.where(LogLines.withMessage(output, "Request completed"), "http.request.id",
				requestId);
		assertThat(lines).hasSize(1);
		return lines.get(0);
	}

	private static String requestId(MockHttpServletResponse response) {
		String id = response.getHeader("X-Request-Id");
		assertThat(id).isNotNull();
		assertThat(UuidV7.parseClientId(id)).as("X-Request-Id is a UUID v7: %s", id).isPresent();
		return id;
	}

	private MockHttpServletResponse perform(MockHttpServletRequestBuilder request, String subject) throws Exception {
		return this.mockMvc.perform(request.header("Authorization", "Bearer " + TestTokens.trusted(subject)))
			.andReturn()
			.getResponse();
	}

	private UUID userId(String subject) {
		return this.jdbcClient.sql("SELECT id FROM users WHERE auth_provider = 'FIREBASE' AND auth_subject = ?")
			.param(subject)
			.query(UUID.class)
			.single();
	}

	private static String newSubject() {
		return "test-" + UUID.randomUUID();
	}

}
