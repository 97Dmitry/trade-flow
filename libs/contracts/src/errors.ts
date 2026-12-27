import type { components } from "../api.js";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly data: components["schemas"]["Error"],
  ) {
    super(data.message);
  }
}
