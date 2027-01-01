package com.bondworks.config;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

@Configuration
public class AsyncConfig {
  // Separate expiry from Kafka sends, which can block waiting for broker metadata.
  @Bean
  ThreadPoolTaskScheduler taskScheduler() {
    var scheduler = new ThreadPoolTaskScheduler();
    scheduler.setPoolSize(3);
    scheduler.setThreadNamePrefix("lifecycle-");
    return scheduler;
  }

  @Bean(destroyMethod = "shutdown")
  ScheduledExecutorService quoteScheduler() {
    return Executors.newScheduledThreadPool(6);
  }
}
