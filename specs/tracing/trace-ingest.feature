Feature: Trace ingestion

  Scenario: Agent sends trace and dashboard lists it
    Given a valid API key for project "demo"
    When the agent creates a trace with input "hello"
    And the agent completes the trace with output "world"
    Then the dashboard lists the trace for project "demo"
    And an unauthenticated dashboard request is rejected
