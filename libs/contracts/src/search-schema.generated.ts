// pnpm api:generate
export const schemas = {
  "SearchQuery": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "q": {
        "type": "string",
        "maxLength": 160
      },
      "category": {
        "type": "string",
        "maxLength": 64
      },
      "city": {
        "type": "string",
        "maxLength": 80
      },
      "phase": {
        "type": "string",
        "enum": [
          "SCHEDULED",
          "LIVE",
          "SETTLING"
        ]
      },
      "minPriceMinor": {
        "type": "string",
        "pattern": "^(0|[1-9][0-9]*)$",
        "examples": [
          "10500000"
        ],
        "maxLength": 15
      },
      "maxPriceMinor": {
        "type": "string",
        "pattern": "^(0|[1-9][0-9]*)$",
        "examples": [
          "10500000"
        ],
        "maxLength": 15
      },
      "sort": {
        "type": "string",
        "enum": [
          "price_asc",
          "price_desc",
          "newest",
          "ending_soon",
          "relevance"
        ]
      },
      "limit": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100
      },
      "cutAt": {
        "type": "string",
        "format": "date-time"
      },
      "continuation": {
        "type": "string",
        "pattern": "^[A-Za-z0-9_-]+$",
        "minLength": 1,
        "maxLength": 2800
      },
      "preview": {
        "type": "boolean"
      }
    },
    "required": [
      "limit",
      "sort",
      "cutAt"
    ]
  },
  "SearchResult": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "items": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "id": {
              "type": "string",
              "format": "uuid"
            },
            "version": {
              "type": "string",
              "pattern": "^[1-9][0-9]{0,18}$"
            }
          },
          "required": [
            "id",
            "version"
          ]
        },
        "maxItems": 100
      },
      "next": {
        "anyOf": [
          {
            "type": "string",
            "pattern": "^[A-Za-z0-9_-]+$",
            "minLength": 1,
            "maxLength": 2800
          },
          {
            "type": "null"
          }
        ]
      },
      "measuredAt": {
        "type": "string",
        "format": "date-time"
      },
      "freshness": {
        "type": "string",
        "enum": [
          "caught_up",
          "lagging"
        ]
      }
    },
    "required": [
      "items",
      "next",
      "measuredAt",
      "freshness"
    ]
  },
  "SearchError": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "code": {
        "type": "string",
        "enum": [
          "SEARCH_CURSOR_EXPIRED",
          "SEARCH_RESTART_REQUIRED",
          "SEARCH_STALE",
          "SEARCH_UNAVAILABLE",
          "INVALID_SEARCH",
          "ACCESS_DENIED"
        ]
      }
    },
    "required": [
      "code"
    ]
  }
};
export type SearchQuery = { "q"?: string; "category"?: string; "city"?: string; "phase"?: "SCHEDULED" | "LIVE" | "SETTLING"; "minPriceMinor"?: string; "maxPriceMinor"?: string; "sort": "price_asc" | "price_desc" | "newest" | "ending_soon" | "relevance"; "limit": number; "cutAt": string; "continuation"?: string; "preview"?: boolean };
export type SearchResult = { "items": Array<{ "id": string; "version": string }>; "next": string | null; "measuredAt": string; "freshness": "caught_up" | "lagging" };
export type SearchError = { "code": "SEARCH_CURSOR_EXPIRED" | "SEARCH_RESTART_REQUIRED" | "SEARCH_STALE" | "SEARCH_UNAVAILABLE" | "INVALID_SEARCH" | "ACCESS_DENIED" };
