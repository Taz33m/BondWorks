package com.bondworks.common;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

public final class AfterCommit {
  private static final Logger log = LoggerFactory.getLogger(AfterCommit.class);

  private AfterCommit() {}

  /** A notification failure must not turn a committed trade into a failed HTTP response. */
  public static void run(Runnable action) {
    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
      @Override
      public void afterCommit() {
        try {
          action.run();
        } catch (RuntimeException failure) {
          log.warn("Post-commit update failed", failure);
        }
      }
    });
  }
}
