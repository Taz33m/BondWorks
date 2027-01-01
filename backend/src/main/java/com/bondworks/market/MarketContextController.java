package com.bondworks.market;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/market")
public class MarketContextController {
  private final MarketContextService marketContextService;

  public MarketContextController(MarketContextService marketContextService) {
    this.marketContextService = marketContextService;
  }

  @GetMapping("/yield-curve")
  List<Map<String, Object>> yieldCurve(@RequestParam(value = "as_of", required = false) LocalDate asOf) {
    return marketContextService.latestYieldCurve(asOf);
  }

  @GetMapping("/reference-rates")
  List<Map<String, Object>> referenceRates(@RequestParam(value = "as_of", required = false) LocalDate asOf) {
    return marketContextService.latestReferenceRates(asOf);
  }

  @GetMapping("/context")
  Map<String, Object> context(@RequestParam(value = "as_of", required = false) LocalDate asOf) {
    return marketContextService.context(asOf);
  }
}
