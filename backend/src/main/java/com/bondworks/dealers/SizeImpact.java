package com.bondworks.dealers;

import com.bondworks.common.Numbers;
import java.math.BigDecimal;

/** Synthetic size curve shared by pre-trade guidance and simulated prices. */
public final class SizeImpact {
  private static final BigDecimal STANDARD = new BigDecimal("5000000");
  private static final BigDecimal RAMP = new BigDecimal("20000000");

  private SizeImpact() {}

  public static BigDecimal pressure(BigDecimal quantity) {
    return Numbers.div(quantity.subtract(STANDARD).max(BigDecimal.ZERO).min(RAMP), RAMP);
  }

  public static BigDecimal premiumBps(BigDecimal quantity, BigDecimal capacity) {
    var unused = BigDecimal.ONE.subtract(capacity.max(BigDecimal.ZERO).min(BigDecimal.ONE));
    return Numbers.scale(pressure(quantity).multiply(unused).multiply(BigDecimal.valueOf(4)), 6);
  }
}
