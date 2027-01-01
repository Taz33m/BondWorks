package com.bondworks.execution;

import com.bondworks.common.ApiException;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;

/** The structured justification saved alongside a non-leading fill. */
record ExecutionRationale(String code, String text) {
  private static final Set<String> CODES = Set.of(
      "FASTER_RESPONSE", "RELATIONSHIP_COVERAGE", "SETTLEMENT_RELIABILITY",
      "SIZE_CAPACITY", "NEGOTIATED_IMPROVEMENT", "OTHER");

  static ExecutionRationale required(Map<String, Object> request) {
    Object raw = request.get("reason_code");
    if (raw == null || (raw instanceof String s && s.isBlank())) {
      throw invalid("BEST_EXECUTION_RATIONALE_REQUIRED", "Choose a reason for executing a non-best quote");
    }
    if (!(raw instanceof String code) || !CODES.contains(code.strip())) {
      throw invalid("INVALID_REASON_CODE", "Choose a supported execution reason");
    }
    Object detail = request.get("reason_text");
    if (detail != null && !(detail instanceof String)) {
      throw invalid("INVALID_REASON_TEXT", "Additional details must be text");
    }
    String text = detail == null ? "" : ((String) detail).strip();
    if (text.length() > 1000 || text.indexOf(0) >= 0) {
      throw invalid("INVALID_REASON_TEXT", "Enter up to 1,000 characters without null bytes");
    }
    if (code.strip().equals("OTHER") && text.isEmpty()) {
      throw invalid("REASON_TEXT_REQUIRED", "Explain why you chose this quote");
    }
    return new ExecutionRationale(code.strip(), text.isEmpty() ? null : text);
  }

  private static ApiException invalid(String code, String message) {
    return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
  }
}
