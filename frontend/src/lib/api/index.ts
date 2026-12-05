import { liveApi } from "./live";
import { mockApi } from "./mock";
import type { PetungApi } from "./types";

export const API_MODE = process.env.NEXT_PUBLIC_API_MODE === "mock" ? "mock" : "live";

export const api: PetungApi = API_MODE === "live" ? liveApi : mockApi;

export * from "./types";
