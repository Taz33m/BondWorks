package com.bondworks.dealers;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.math.BigDecimal;
import java.util.Map;

/** Single schedule for the demo ticket, simulation and recovery of pending invitations. */
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
public record ScriptedTreasury(boolean responds, Integer delayMs, BigDecimal spreadBps, Integer ttlSeconds) {
  public static final String BOND = "UST-10Y-2036";

  private static final Map<String, ScriptedTreasury> SCHEDULE = Map.of(
      "JPM", new ScriptedTreasury(true, 286, new BigDecimal("7.8"), null),
      "CITI", new ScriptedTreasury(true, 412, new BigDecimal("5.7"), null),
      "GS", new ScriptedTreasury(true, 830, new BigDecimal("6.5"), null),
      "MS", new ScriptedTreasury(true, 1200, new BigDecimal("9.3"), null),
      "BOFA", new ScriptedTreasury(true, 1900, new BigDecimal("10.2"), null),
      "BARC", new ScriptedTreasury(true, 4800, new BigDecimal("12.0"), 3),
      "DB", new ScriptedTreasury(false, null, null, null));

  public static String[] dealerCodes() {
    return SCHEDULE.keySet().toArray(String[]::new);
  }

  public static ScriptedTreasury lookup(Object bondCode, Object dealerCode) {
    return BOND.equals(bondCode) ? SCHEDULE.get(dealerCode) : null;
  }

  public String description(String side) {
    if (!responds) return "No response";
    String action = "SELL".equalsIgnoreCase(side) ? "bid" : "offer";
    String lifetime = ttlSeconds == null ? "until RFQ expiry" : ttlSeconds + "s lifetime";
    return delayMs + " ms · " + spreadBps + " bps " + action + " · " + lifetime;
  }
}
