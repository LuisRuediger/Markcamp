package com.markcamp.backend;

import java.util.List;
import java.util.Objects;

import org.springframework.boot.test.system.CapturedOutput;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads the log lines captured by {@code OutputCaptureExtension}, which the application writes as JSON in ECS on
 * standard output (ADR 0009).
 * <p>
 * Spring Boot's ECS formatter nests dotted names: a field logged as {@code markcamp.project.id} comes out as
 * {@code {"markcamp": {"project": {"id": ...}}}}. {@link #field} takes the dotted name and walks the nesting, so tests
 * use the same names as the code.
 */
public final class LogLines {

	private static final JsonMapper MAPPER = JsonMapper.builder().build();

	private LogLines() {
	}

	/**
	 * Every JSON line of the captured standard output, in order. Lines that are not JSON are skipped: Spring Boot's
	 * banner is plain text and lands in the capture when a test class starts a new context. To assert that every
	 * line is JSON, use {@link #parseEach} on the part of the output a test produced.
	 */
	public static List<JsonNode> of(CapturedOutput output) {
		return output.getOut().lines().filter((line) -> line.startsWith("{")).map(LogLines::parse).toList();
	}

	/**
	 * The captured lines with this exact message.
	 */
	public static List<JsonNode> withMessage(CapturedOutput output, String message) {
		return of(output).stream().filter((line) -> message.equals(field(line, "message"))).toList();
	}

	/**
	 * Parses every non-blank line of the text, failing on the first that is not a JSON object.
	 */
	public static List<JsonNode> parseEach(String text) {
		return text.lines().filter((line) -> !line.isBlank()).map(LogLines::parse).toList();
	}

	/**
	 * The value of a field by its dotted name ({@code "log.level"}, {@code "http.request.id"}) as text, or
	 * {@code null} when the line does not have it.
	 */
	public static String field(JsonNode line, String dottedName) {
		JsonNode node = line;
		for (String part : dottedName.split("\\.")) {
			node = node.get(part);
			if (node == null) {
				return null;
			}
		}
		return node.isValueNode() ? node.asString() : node.toString();
	}

	/**
	 * The lines that have this value in this field.
	 */
	public static List<JsonNode> where(List<JsonNode> lines, String dottedName, Object value) {
		String expected = String.valueOf(value);
		return lines.stream().filter((line) -> Objects.equals(expected, field(line, dottedName))).toList();
	}

	private static JsonNode parse(String line) {
		try {
			JsonNode node = MAPPER.readTree(line);
			if (!node.isObject()) {
				throw new AssertionError("Log line is not a JSON object: " + line);
			}
			return node;
		}
		catch (JacksonException ex) {
			throw new AssertionError("Log line is not JSON: " + line, ex);
		}
	}

}
