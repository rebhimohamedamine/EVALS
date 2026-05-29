# Dataset API

Default backend:

```text
http://localhost:4097
```

## Single-Turn Datasets

Create:

```http
POST /evaluation/datasets
```

```json
{
  "projectId": "my-project",
  "name": "my-dataset",
  "description": "Dataset description",
  "sourceType": "manual",
  "sourceMetadata": {}
}
```

List:

```http
GET /evaluation/datasets?projectId=<projectId>
```

Fetch:

```http
GET /evaluation/datasets/<datasetId>
```

Upload examples:

```http
POST /evaluation/datasets/<datasetId>/examples
```

```json
{
  "examples": [
    {
      "input": "question",
      "groundTruth": "expected answer",
      "metadata": {
        "caseId": "case-1"
      }
    }
  ]
}
```

## From Traces

```http
POST /evaluation/datasets/from-traces
```

Use when the user has trace ids and golden outputs.

## Conversation Datasets

Routes live under:

```text
/evaluation/conversations/datasets
```

Use for multi-turn eval rows.

