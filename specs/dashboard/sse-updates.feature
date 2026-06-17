Feature: Dashboard SSE live updates

  Scenario: Trace completion publishes a dashboard event
    Given a valid API key for project "demo"
    When a trace completes for project "demo"
    Then subscribers receive a "trace.completed" event for that project

  Scenario: UI can subscribe to project-scoped SSE
    Given a valid API key for project "demo"
    When the client opens "GET /dashboard/api/events?projectId=demo"
    Then the response is an event stream
