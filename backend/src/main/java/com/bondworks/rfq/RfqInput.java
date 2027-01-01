package com.bondworks.rfq;

import com.bondworks.common.ApiException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Locale;
import org.springframework.http.HttpStatus;

public final class RfqInput {
  private RfqInput() {}

  public static String side(Object raw) {
    String side = String.valueOf(raw).trim().toUpperCase(Locale.ROOT);
    if (!side.equals("BUY") && !side.equals("SELL")) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_SIDE", "RFQ side must be BUY or SELL");
    }
    return side;
  }

  public static BigDecimal quantity(Object raw) {
    try {
      BigDecimal value = new BigDecimal(String.valueOf(raw)).stripTrailingZeros();
      if (value.signum() > 0 && value.scale() <= 2 && value.compareTo(BigDecimal.TEN.pow(18)) < 0) {
        return value.setScale(Math.max(0, value.scale()));
      }
    } catch (NumberFormatException | ArithmeticException ignored) {
      // Report the same input error for invalid or unrepresentable values.
    }
    throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_QUANTITY",
        "Enter a positive quantity with at most 18 whole digits and two decimal places");
  }

  public static int timeInForce(Object raw) {
    try {
      int seconds = Integer.parseInt(String.valueOf(raw));
      if (seconds > 0) return seconds;
    } catch (NumberFormatException ignored) {
      // Fall through to the common API error.
    }
    throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_TIF", "Time in force must be a positive whole number of seconds");
  }

  public static LocalDate settlement(Object raw) {
    try {
      LocalDate date = LocalDate.parse(String.valueOf(raw));
      if (date.getYear() >= 1 && date.getYear() <= 9999) return date;
    } catch (DateTimeParseException ignored) {
      // Fall through to the common API error.
    }
    throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_SETTLEMENT_DATE", "Enter a valid settlement date (YYYY-MM-DD)");
  }
}
