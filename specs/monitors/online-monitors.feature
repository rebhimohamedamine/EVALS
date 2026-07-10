Feature: Online trace monitors

  Scenario: Monitor evaluates a completed trace
    Given a project "demo" with an enabled monitor at 100% sample rate
    When a trace completes for project "demo"
    Then a monitor eval job is enqueued
    And eval results appear for the monitor within 30 seconds

  Scenario: Monitor CRUD via API
    Given a valid API key for project "demo"
    When the user creates a monitor named "quality-gate"
    Then the monitor appears in the project monitor list
    And the user can fetch monitor results by monitor id
