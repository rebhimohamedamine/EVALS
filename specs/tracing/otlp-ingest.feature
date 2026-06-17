Feature: OTLP trace ingestion

  Scenario: OTLP batch is accepted and processed asynchronously
    Given a valid API key for project "demo"
    When the client posts an OTLP JSON trace batch to "/v1/traces"
    Then the API responds with status queued
    And after the worker processes the job the dashboard lists the imported trace

Feature: Dashboard cost enrichment

  Scenario: Completed traces include estimated cost
    Given a valid API key for project "demo"
    When the agent creates and completes a trace with LLM token usage
    Then the dashboard trace list includes token totals and estimated cost in USD
