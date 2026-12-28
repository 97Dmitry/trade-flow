// pnpm api:generate
export const schemas = {
  "AnalyticsSummary": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "sales": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "count": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "sumMinor": {
                "type": "string",
                "pattern": "^(0|[1-9][0-9]*)$",
                "examples": [
                  "10500000"
                ]
              }
            },
            "required": [
              "count",
              "sumMinor"
            ]
          },
          "purchases": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "count": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "sumMinor": {
                "type": "string",
                "pattern": "^(0|[1-9][0-9]*)$",
                "examples": [
                  "10500000"
                ]
              }
            },
            "required": [
              "count",
              "sumMinor"
            ]
          },
          "wonLots": {
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991
          },
          "participatedSoldLots": {
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991
          },
          "winRatePercent": {
            "anyOf": [
              {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              {
                "type": "null"
              }
            ]
          },
          "winRateStatus": {
            "type": "string",
            "enum": [
              "confirmed",
              "none",
              "incomplete"
            ]
          }
        },
        "required": [
          "sales",
          "purchases",
          "wonLots",
          "participatedSoldLots",
          "winRatePercent"
        ]
      },
      "meta": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "generation": {
            "type": "string",
            "pattern": "^g[0-9]{1,16}$"
          },
          "computedAt": {
            "type": "string",
            "format": "date-time"
          },
          "measuredAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "lastVerifiedAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "freshness": {
            "type": "string",
            "enum": [
              "caught_up",
              "lagging",
              "incomplete",
              "unknown"
            ]
          },
          "gaps": {
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "RANGE_LOST",
                "QUARANTINE",
                "MISSING_DEADLINE",
                "TELEMETRY_UNAVAILABLE",
                "PROJECTION_MISMATCH",
                "INCOMPLETE_HISTORY"
              ]
            },
            "maxItems": 12
          }
        },
        "required": [
          "generation",
          "computedAt",
          "measuredAt",
          "lastVerifiedAt",
          "freshness",
          "gaps"
        ]
      }
    },
    "required": [
      "data",
      "meta"
    ]
  },
  "Turnover": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "date": {
                  "type": "string",
                  "format": "date"
                },
                "category": {
                  "type": "string",
                  "maxLength": 128
                },
                "count": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991
                },
                "sumMinor": {
                  "type": "string",
                  "pattern": "^(0|[1-9][0-9]*)$",
                  "examples": [
                    "10500000"
                  ]
                }
              },
              "required": [
                "date",
                "category",
                "count",
                "sumMinor"
              ]
            },
            "maxItems": 10000
          }
        },
        "required": [
          "items"
        ]
      },
      "meta": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "generation": {
            "type": "string",
            "pattern": "^g[0-9]{1,16}$"
          },
          "computedAt": {
            "type": "string",
            "format": "date-time"
          },
          "measuredAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "lastVerifiedAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "freshness": {
            "type": "string",
            "enum": [
              "caught_up",
              "lagging",
              "incomplete",
              "unknown"
            ]
          },
          "gaps": {
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "RANGE_LOST",
                "QUARANTINE",
                "MISSING_DEADLINE",
                "TELEMETRY_UNAVAILABLE",
                "PROJECTION_MISMATCH",
                "INCOMPLETE_HISTORY"
              ]
            },
            "maxItems": 12
          }
        },
        "required": [
          "generation",
          "computedAt",
          "measuredAt",
          "lastVerifiedAt",
          "freshness",
          "gaps"
        ]
      }
    },
    "required": [
      "data",
      "meta"
    ]
  },
  "Activity": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "buyer": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "lots": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "hours": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "properties": {
                    "day": {
                      "type": "string",
                      "format": "date"
                    },
                    "hour": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 23
                    },
                    "bids": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    },
                    "lots": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    }
                  },
                  "required": [
                    "day",
                    "hour",
                    "bids",
                    "lots"
                  ]
                },
                "maxItems": 10000
              }
            },
            "required": [
              "lots",
              "hours"
            ]
          },
          "seller": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "bids": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "lots": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "participants": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "extendedLots": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "known": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "missing": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "nearDeadline": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "nearDeadlinePercent": {
                "anyOf": [
                  {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 100
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "distribution": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "properties": {
                    "bids": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    },
                    "lots": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    }
                  },
                  "required": [
                    "bids",
                    "lots"
                  ]
                },
                "maxItems": 10000
              }
            },
            "required": [
              "bids",
              "lots",
              "participants",
              "extendedLots",
              "known",
              "missing",
              "nearDeadline",
              "nearDeadlinePercent",
              "distribution"
            ]
          }
        },
        "required": [
          "buyer",
          "seller"
        ]
      },
      "meta": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "generation": {
            "type": "string",
            "pattern": "^g[0-9]{1,16}$"
          },
          "computedAt": {
            "type": "string",
            "format": "date-time"
          },
          "measuredAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "lastVerifiedAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "freshness": {
            "type": "string",
            "enum": [
              "caught_up",
              "lagging",
              "incomplete",
              "unknown"
            ]
          },
          "gaps": {
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "RANGE_LOST",
                "QUARANTINE",
                "MISSING_DEADLINE",
                "TELEMETRY_UNAVAILABLE",
                "PROJECTION_MISMATCH",
                "INCOMPLETE_HISTORY"
              ]
            },
            "maxItems": 12
          }
        },
        "required": [
          "generation",
          "computedAt",
          "measuredAt",
          "lastVerifiedAt",
          "freshness",
          "gaps"
        ]
      }
    },
    "required": [
      "data",
      "meta"
    ]
  },
  "PriceHistory": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "ordinal": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991
                },
                "amountMinor": {
                  "type": "string",
                  "pattern": "^(0|[1-9][0-9]*)$",
                  "examples": [
                    "10500000"
                  ]
                },
                "acceptedAt": {
                  "type": "string",
                  "format": "date-time"
                },
                "endsAt": {
                  "type": "string",
                  "format": "date-time"
                }
              },
              "required": [
                "ordinal",
                "amountMinor",
                "acceptedAt",
                "endsAt"
              ]
            },
            "maxItems": 100
          },
          "nextCursor": {
            "anyOf": [
              {
                "type": "string",
                "pattern": "^[1-9][0-9]{0,15}$"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "items",
          "nextCursor"
        ]
      },
      "meta": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "generation": {
            "type": "string",
            "pattern": "^g[0-9]{1,16}$"
          },
          "computedAt": {
            "type": "string",
            "format": "date-time"
          },
          "measuredAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "lastVerifiedAt": {
            "anyOf": [
              {
                "type": "string",
                "format": "date-time"
              },
              {
                "type": "null"
              }
            ]
          },
          "freshness": {
            "type": "string",
            "enum": [
              "caught_up",
              "lagging",
              "incomplete",
              "unknown"
            ]
          },
          "gaps": {
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "RANGE_LOST",
                "QUARANTINE",
                "MISSING_DEADLINE",
                "TELEMETRY_UNAVAILABLE",
                "PROJECTION_MISMATCH",
                "INCOMPLETE_HISTORY"
              ]
            },
            "maxItems": 12
          }
        },
        "required": [
          "generation",
          "computedAt",
          "measuredAt",
          "lastVerifiedAt",
          "freshness",
          "gaps"
        ]
      }
    },
    "required": [
      "data",
      "meta"
    ]
  }
};
