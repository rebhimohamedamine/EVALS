Feature: Alert rules and webhook dispatch

  Scenario: Eval score below threshold fires webhook
    Given a project "demo" with an alert rule for eval score below 0.5
    And a webhook URL configured on the rule
    When a monitor eval completes with score 0.3
    Then the alert history records a fired event
    And the webhook receives a Slack-compatible JSON payload
