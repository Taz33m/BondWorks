package com.bondworks.common;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;

public record HistoryPage(List<Map<String, Object>> items, @JsonProperty("next_before") UUID nextBefore) {
  public static int fetchSize(int limit) {
    if (limit < 1 || limit > 100) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_LIMIT", "Choose a page size between 1 and 100");
    }
    return limit + 1;
  }

  public static HistoryPage of(List<Map<String, Object>> rows, int limit) {
    if (rows.size() <= limit) return new HistoryPage(rows, null);
    var items = List.copyOf(rows.subList(0, limit));
    return new HistoryPage(items, (UUID) items.getLast().get("id"));
  }
}
