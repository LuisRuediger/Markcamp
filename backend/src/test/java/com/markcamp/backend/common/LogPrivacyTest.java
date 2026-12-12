package com.markcamp.backend.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.http.MediaType;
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
 * Runs a whole flow with the log captured and checks that no personal data reaches it (ADR 0009, rule 9). A new log
 * call that carries data belongs in this flow.
 * <p>
 * No MockMvc printing: on failure it prints the Authorization header into the captured output.
 */
@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@ExtendWith(OutputCaptureExtension.class)
class LogPrivacyTest implements PostgresTestContainer {

	private static final String NAME = "Isca do Quintal";

	private static final String LATITUDE = "-26.91937";

	private static final String LONGITUDE = "-49.06613";

	@TestBean(methodName = "com.markcamp.backend.TestTokens#jwtDecoder")
	JwtDecoder jwtDecoder;

	@Autowired
	MockMvc mockMvc;

	@Autowired
	JdbcClient jdbcClient;

	@Test
	void wholeFlowLogsJsonWithIdsOnlyAndOneRequestIdPerRequest(CapturedOutput output) throws Exception {
		// Only what this test produces: the output before it can hold Spring Boot's plain-text banner.
		int start = output.getOut().length();
		String subject = "test-" + UUID.randomUUID();
		String token = TestTokens.trusted(subject);

		String projectId = UuidV7.generate().toString();
		assertThat(perform(post("/api/projects").contentType(MediaType.APPLICATION_JSON)
			.content("{\"id\": \"%s\", \"name\": \"Project\"}".formatted(projectId)), token).getStatus()).isEqualTo(201);

		String sites = "/api/projects/" + projectId + "/bait-sites";
		String siteId = UuidV7.generate().toString();
		MockHttpServletResponse siteCreated = perform(post(sites).contentType(MediaType.APPLICATION_JSON).content("""
				{"id": "%s", "name": "%s", "latitude": %s, "longitude": %s,
				"installation": {"id": "%s", "occurredAt": "2025-10-01T09:00:00-03:00"}}
				""".formatted(siteId, NAME, LATITUDE, LONGITUDE, UuidV7.generate())), token);
		assertThat(siteCreated.getStatus()).isEqualTo(201);

		String events = sites + "/" + siteId + "/events";
		String eventId = UuidV7.generate().toString();
		assertThat(perform(post(events).contentType(MediaType.APPLICATION_JSON)
			.content("{\"id\": \"%s\", \"type\": \"CAPTURED\", \"occurredAt\": \"2025-10-05T09:00:00-03:00\"}"
				.formatted(eventId)), token).getStatus()).isEqualTo(201);
		assertThat(perform(post(events + "/" + eventId + "/void"), token).getStatus()).isEqualTo(200);

		MockHttpServletResponse missingToken = this.mockMvc.perform(get("/api/me")).andReturn().getResponse();
		MockHttpServletResponse tamperedToken = perform(get("/api/me"), tampered(token));
		assertThat(missingToken.getStatus()).isEqualTo(401);
		assertThat(tamperedToken.getStatus()).isEqualTo(401);

		// Every line is JSON: parseEach fails on the first that is not.
		List<JsonNode> lines = LogLines.parseEach(output.getOut().substring(start));
		assertThat(lines).isNotEmpty();
		assertThat(output.getAll()).doesNotContain(NAME, LATITUDE.substring(1), LONGITUDE.substring(1), "eyJ", "Bearer",
				subject);

		String userId = userId(subject).toString();
		List<JsonNode> siteLines = LogLines.where(lines, "http.request.id", siteCreated.getHeader("X-Request-Id"));
		assertThat(siteLines).allSatisfy((line) -> assertThat(LogLines.field(line, "user.id")).isEqualTo(userId));
		assertThat(siteLines).extracting((line) -> LogLines.field(line, "message"))
			.contains("Bait site created", "Request completed");
		assertThat(LogLines.where(siteLines, "message", "Request completed")).singleElement()
			.satisfies((line) -> assertThat(LogLines.field(line, "http.response.status_code")).isEqualTo("201"));

		assertRejected(lines, missingToken, "missing_token", "INFO");
		assertRejected(lines, tamperedToken, "invalid_token", "WARN");
	}

	private static void assertRejected(List<JsonNode> lines, MockHttpServletResponse response, String failure,
			String level) {
		List<JsonNode> requestLines = LogLines.where(lines, "http.request.id", response.getHeader("X-Request-Id"));
		assertThat(LogLines.where(requestLines, "message", "Authentication rejected")).singleElement()
			.satisfies((line) -> {
				assertThat(LogLines.field(line, "markcamp.auth.failure")).isEqualTo(failure);
				assertThat(LogLines.field(line, "log.level")).isEqualTo(level);
				assertThat(LogLines.field(line, "user.id")).isNull();
			});
		assertThat(LogLines.where(requestLines, "message", "Request completed")).singleElement()
			.satisfies((line) -> assertThat(LogLines.field(line, "http.response.status_code")).isEqualTo("401"));
	}

	// A valid token with one character of its signature changed: well formed, signed by no one.
	private static String tampered(String token) {
		int index = token.length() - 10;
		char replacement = (token.charAt(index) == 'A') ? 'B' : 'A';
		return token.substring(0, index) + replacement + token.substring(index + 1);
	}

	private MockHttpServletResponse perform(MockHttpServletRequestBuilder request, String token) throws Exception {
		return this.mockMvc.perform(request.header("Authorization", "Bearer " + token)).andReturn().getResponse();
	}

	private UUID userId(String subject) {
		return this.jdbcClient.sql("SELECT id FROM users WHERE auth_provider = 'FIREBASE' AND auth_subject = ?")
			.param(subject)
			.query(UUID.class)
			.single();
	}

}
