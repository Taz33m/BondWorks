package com.bondworks.market;

import com.bondworks.common.ApiException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MarketContextService {
  private final JdbcTemplate jdbc;

  public MarketContextService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  private LocalDate cutoff(LocalDate asOf) {
    var today = jdbc.queryForObject("SELECT current_date", LocalDate.class);
    if (asOf != null && asOf.isAfter(today)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "FUTURE_MARKET_DATE", "Use today's date or an earlier date");
    }
    return asOf == null ? today : asOf;
  }

  public List<Map<String, Object>> latestYieldCurve(LocalDate asOf) {
    return curve(cutoff(asOf));
  }

  private List<Map<String, Object>> curve(LocalDate date) {
    return jdbc.queryForList("""
        WITH points AS (
          SELECT DISTINCT ON (tenor) curve_date, tenor, rate, source
          FROM yield_curve_points
          WHERE curve_date = (SELECT MAX(curve_date) FROM yield_curve_points WHERE curve_date <= ?)
          ORDER BY tenor, created_at DESC, source
        )
        SELECT * FROM points
        ORDER BY CASE tenor
          WHEN '1M' THEN 1 WHEN '2M' THEN 2 WHEN '3M' THEN 3 WHEN '4M' THEN 4
          WHEN '6M' THEN 5 WHEN '1Y' THEN 6 WHEN '2Y' THEN 7 WHEN '3Y' THEN 8
          WHEN '5Y' THEN 9 WHEN '7Y' THEN 10 WHEN '10Y' THEN 11 WHEN '20Y' THEN 12
          WHEN '30Y' THEN 13 ELSE 99 END, tenor
        """, date);
  }

  public List<Map<String, Object>> latestReferenceRates(LocalDate asOf) {
    return rates(cutoff(asOf));
  }

  private List<Map<String, Object>> rates(LocalDate date) {
    return jdbc.queryForList("""
        SELECT DISTINCT ON (rate_type) rate_date, rate_type, value, volume, source
        FROM reference_rates WHERE rate_date <= ?
        ORDER BY rate_type, rate_date DESC, created_at DESC, source
        """, date);
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> context(LocalDate asOf) {
    var date = cutoff(asOf);
    return Map.of(
        "as_of", date,
        "yield_curve", curve(date),
        "reference_rates", rates(date),
        "rates_regime", "Stable",
        "market_status", "OPEN");
  }
}
