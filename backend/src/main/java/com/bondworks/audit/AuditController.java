package com.bondworks.audit;

import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/audit-events")
public class AuditController {
  private final AuditService auditService;

  public AuditController(AuditService auditService) {
    this.auditService = auditService;
  }

  @GetMapping
  List<Map<String, Object>> list(@RequestParam(required = false) String search, @RequestParam(required = false) String event_type) {
    return auditService.page(search, event_type, null, 300).events();
  }

  @GetMapping("/page")
  AuditService.Page page(@RequestParam(required = false) String search,
                         @RequestParam(required = false) String event_type,
                         @RequestParam(required = false) Long before,
                         @RequestParam(defaultValue = "100") int limit) {
    return auditService.page(search, event_type, before, limit);
  }
}
