Feature: Alert rules and webhook dispatch

  Scenario: Eval score below threshold fires webhook
    Given a project "demo" with an alert rule for eval score below 0.5
    And a webhook URL configured on the rule
    When a monitor eval completes with score 0.3
    Then the alert history records a fired event
    And the webhook receives a Slack-compatible JSON payload

  Scenario: Metric condition over a window fires once inside cooldown
    Given a project "demo" with a metric.threshold rule on average latency
    And a webhook URL configured on the rule
    When traces in the window breach the latency threshold
    Then the webhook is posted once
    And a second completed trace inside the window does not post again

  Scenario: Error rate uses failed over total
    Given an error.rate.above rule with threshold 0.5
    When one trace fails among several successful traces
    Then the alert does not fire
    When failed/total over the window exceeds 0.5
    Then the alert fires

  Scenario: Private webhook URL is rejected
    Given a user saves an alert rule with webhook URL "http://127.0.0.1/hook"
    Then the API rejects the URL

  Scenario: Test endpoint delivers
    Given a saved alert rule with a public webhook URL
    When the user posts /alerts/rules/:id/test
    Then the webhook receives a test payload
    And history records the delivery without consuming cooldown
