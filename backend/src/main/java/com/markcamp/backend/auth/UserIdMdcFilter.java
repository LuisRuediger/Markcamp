package com.markcamp.backend.auth;

import java.io.IOException;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.slf4j.MDC;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Puts the internal user id in the MDC as {@code user.id} once the request is authenticated, so that every later line
 * of the request has it and no log call passes it by hand (ADR 0009, rule 4).
 * <p>
 * Never removes it: RequestLogFilter clears the MDC after the access line, which then has the user too. Not a Spring
 * bean on purpose: Spring Boot would also register it as a servlet filter, outside the security chain.
 */
class UserIdMdcFilter extends OncePerRequestFilter {

	@Override
	protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
			throws ServletException, IOException {
		Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
		if (authentication != null && authentication.getPrincipal() instanceof AuthenticatedUser user) {
			MDC.put("user.id", user.id().toString());
		}
		chain.doFilter(request, response);
	}

}
