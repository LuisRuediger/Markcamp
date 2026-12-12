package com.markcamp.backend.auth;

import java.io.IOException;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.security.web.AuthenticationEntryPoint;

/**
 * Logs each rejected authentication once, then answers exactly as Spring Security's default entry point does
 * (ADR 0009, rule 7).
 * <p>
 * The resource server uses this one entry point for both cases: BearerTokenAuthenticationFilter calls it when a token
 * is present but fails resolution, decoding or validation (an OAuth2AuthenticationException), and
 * ExceptionTranslationFilter calls it when there is no bearer token at all (an InsufficientAuthenticationException).
 * <p>
 * Only a fixed category: never the token, the header, the exception or its message, because an OAuth2Error
 * description can carry claim values.
 */
class AuthenticationRejectedLogger implements AuthenticationEntryPoint {

	private static final Logger log = LoggerFactory.getLogger(AuthenticationRejectedLogger.class);

	private final AuthenticationEntryPoint delegate = new BearerTokenAuthenticationEntryPoint();

	@Override
	public void commence(HttpServletRequest request, HttpServletResponse response,
			AuthenticationException authException) throws IOException, ServletException {
		if (authException instanceof OAuth2AuthenticationException) {
			// A token was sent and rejected: a client with a broken or forged token is worth noticing.
			log.atWarn().addKeyValue("markcamp.auth.failure", "invalid_token").log("Authentication rejected");
		}
		else {
			// No token: normal for a client that is not signed in.
			log.atInfo().addKeyValue("markcamp.auth.failure", "missing_token").log("Authentication rejected");
		}
		this.delegate.commence(request, response, authException);
	}

}
