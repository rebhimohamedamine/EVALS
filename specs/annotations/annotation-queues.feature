Feature: Annotation review queues

  Scenario: Assign traces to a review queue
    Given a project "demo" with an annotation queue "safety-review"
    When traces are assigned to the queue
    Then the queue lists pending traces
    And reviewers can mark traces as reviewed
