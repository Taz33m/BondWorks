package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.transaction.annotation.Transactional;

@Transactional
class MarketContextTest extends PostgresWorkflow {
  @Test
  void ratesAdvanceIndependentlyAndDoNotLeakFutureObservations() throws Exception {
    jdbc.update("DELETE FROM reference_rates");
    jdbc.update("""
        INSERT INTO reference_rates (rate_date, rate_type, value, source, created_at) VALUES
        ('2001-01-01','EFFR', 1, 'first', now()),
        ('2001-01-01','SOFR', 2, 'first', now()),
        ('2001-01-02','SOFR', 3, 'first', now() - interval '1 second'),
        ('2001-01-02','SOFR', 4, 'revised', now()),
        (current_date + 1,'EFFR', 9, 'future', now())
        """);
    var context = read("/api/market/context?as_of=2001-01-02");
    assertThat(context.get("as_of").asText()).isEqualTo("2001-01-02");
    var rates = context.get("reference_rates");
    assertThat(rates.findValuesAsText("rate_type")).containsExactly("EFFR", "SOFR");
    assertThat(rates.at("/1/value").asInt()).isEqualTo(4);
    assertThat(rates).isEqualTo(read("/api/market/reference-rates"));
    assertThat(read("/api/market/reference-rates?as_of=2001-01-01").at("/1/value").asInt()).isEqualTo(2);
    assertThat(read("/api/market/reference-rates?as_of=2000-01-01").isEmpty()).isTrue();
  }

  @Test
  void curveUsesOneDateAndOneSourcePerTenor() throws Exception {
    jdbc.update("DELETE FROM yield_curve_points");
    jdbc.update("""
        INSERT INTO yield_curve_points (curve_date, tenor, rate, source) VALUES
        ('2001-01-01','5Y', 1, 'first'), ('2001-01-02','10Y', 2, 'b'),
        ('2001-01-02','10Y', 3, 'a'), ('2001-01-02','3M', 4, 'b'),
        (current_date + 1,'20Y', 5, 'future')
        """);
    var points = read("/api/market/yield-curve");
    assertThat(points.findValuesAsText("tenor")).containsExactly("3M", "10Y");
    assertThat(points.at("/1/rate").asInt()).isEqualTo(3);
    assertThat(read("/api/market/yield-curve?as_of=2001-01-01").at("/0/tenor").asText()).isEqualTo("5Y");
    mvc.perform(get("/api/market/context?as_of=9999-12-31").header("X-API-Key", KEY))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("FUTURE_MARKET_DATE"));
  }
}
