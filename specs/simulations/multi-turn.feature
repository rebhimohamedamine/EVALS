Feature: Multi-turn agent simulation

  Scenario: Three-turn simulation produces a traced run with verdict
    Given a valid API key for project "demo"
    When the user runs a simulation with maxTurns 3 against a mock agent
    Then the simulation returns a trace id
    And the trace contains llm_call and tool_call steps
    And the simulation verdict is pass or fail
