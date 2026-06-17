Feature: ClickHouse tenancy guardrails

  Scenario: Trace list query without projectId is rejected
    Given ClickHouse is the active trace read backend
    When a trace list query is executed without projectId
    Then the repository rejects the query

  Scenario: Trace list query includes projectId and time range
    Given ClickHouse is the active trace read backend
    When a trace list query includes projectId and StartedAt bounds
    Then the query succeeds
