package com.markcamp.backend.common;

import java.io.IOException;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Gives every request a server-generated id and ends it with one access line (ADR 0009, rules 3 and 6).
 * <p>
 * First of all filters, Spring Security's included, so that a 401 also carries the id, in its log lines and in the
 * {@code X-Request-Id} response header. Not named RequestContextFilter: Spring Boot already has a bean of that name.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
class RequestLogFilter extends OncePerRequestFilter {

	private static final Logger log = LoggerFactory.getLogger(RequestLogFilter.class);

	static final String HEADER = "X-Request-Id";

	@Override
	protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
			throws ServletException, IOException {
		long start = System.nanoTime();
		// Always generated here: an incoming X-Request-Id is untrusted input and is never read (ADR 0009, rule 3).
		String requestId = UuidV7.generate().toString();
		// Starts empty: anything put in the MDC outside a request this filter wraps (an error dispatch, which it skips
		// and the security chain does not) is never cleared, and would show on this request's lines: a stale user.id
		// names the wrong user, and a duplicate name loses the whole line (ADR 0009, rule 10).
		MDC.clear();
		MDC.put("http.request.id", requestId);
		// Before the chain, so that responses written by Spring Security (401) carry it too.
		response.setHeader(HEADER, requestId);
		boolean escaped = true;
		try {
			chain.doFilter(request, response);
			escaped = false;
		}
		finally {
			// An exception that gets this far was answered by no one yet: the status is still the default 200, and
			// the container turns it into a 500.
			int status = escaped ? HttpServletResponse.SC_INTERNAL_SERVER_ERROR : response.getStatus();
			// The path only: a query string can carry anything a client put in it (ADR 0009, rule 2).
			log.atInfo()
				.addKeyValue("http.request.method", request.getMethod())
				.addKeyValue("url.path", request.getRequestURI())
				.addKeyValue("http.response.status_code", status)
				.addKeyValue("event.duration", System.nanoTime() - start)
				.log("Request completed");
			// Clears user.id too, which UserIdMdcFilter puts but never removes, so that the access line above has it.
			MDC.clear();
		}
	}

}
