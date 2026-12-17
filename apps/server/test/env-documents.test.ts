import { describe, expect, it } from "vitest"
import {
  DEFAULT_DOCUMENTS_URL,
  loadDocumentsEnv,
  MIN_DOCUMENTS_TOKEN_LENGTH,
} from "../src/env-documents"
import { loadEnv } from "../src/env"
import { makeConfig } from "./helpers"

const TOKEN = "documents-service-token-0123456789"
const INTERNAL = "documents-internal-token-fedcba9876543210"

describe("documents env (issue #107)", () => {
  it("defaults the service URL and keeps both tokens server-side", () => {
    expect(loadDocumentsEnv({}, { production: false })).toEqual({
      url: DEFAULT_DOCUMENTS_URL,
      serviceToken: "",
      internalToken: "",
    })
    const env = loadDocumentsEnv(
      { url: "http://documents:8099/api/", serviceToken: TOKEN, internalToken: INTERNAL },
      { production: false },
    )
    expect(env.url).toBe("http://documents:8099/api")
    expect(env.serviceToken).toBe(TOKEN)
    expect(env.internalToken).toBe(INTERNAL)
    const config = makeConfig({ DOCUMENTS_TOKEN: TOKEN, DOCUMENTS_INTERNAL_TOKEN: INTERNAL })
    expect(config.DOCUMENTS_URL).toBe(DEFAULT_DOCUMENTS_URL)
    expect(config.DOCUMENTS_TOKEN).toBe(TOKEN)
    expect(config.DOCUMENTS_INTERNAL_TOKEN).toBe(INTERNAL)
  })

  it("fails closed in production on a half-configured surface, never with an ephemeral token", () => {
    expect(() =>
      loadDocumentsEnv({ serviceToken: TOKEN }, { production: true }),
    ).toThrow("must be set together")
    expect(() =>
      loadDocumentsEnv({ internalToken: INTERNAL }, { production: true }),
    ).toThrow("must be set together")
    const off = loadDocumentsEnv({}, { production: true })
    expect(off.serviceToken).toBe("")
    expect(off.internalToken).toBe("")
    const on = loadDocumentsEnv(
      { serviceToken: TOKEN, internalToken: INTERNAL },
      { production: true },
    )
    expect(on.internalToken).toBe(INTERNAL)
    // The full config must not invent a token either.
    const bare = loadEnv({
      source: { AUTH_MODE: "session", OPENCHAT_PASSWORD: "pw" },
      warn: () => {},
    })
    expect(bare.DOCUMENTS_INTERNAL_TOKEN).toBe("")
    expect(bare.DOCUMENTS_TOKEN).toBe("")
  })

  it("refuses short tokens in every mode and a malformed service URL", () => {
    const short = "x".repeat(MIN_DOCUMENTS_TOKEN_LENGTH - 1)
    for (const production of [false, true]) {
      expect(() =>
        loadDocumentsEnv({ serviceToken: short, internalToken: INTERNAL }, { production }),
      ).toThrow("DOCUMENTS_TOKEN must be at least")
      expect(() =>
        loadDocumentsEnv({ serviceToken: TOKEN, internalToken: short }, { production }),
      ).toThrow("DOCUMENTS_INTERNAL_TOKEN must be at least")
    }
    for (const url of ["file:///tmp/x", "ftp://documents:8099", "http://u:p@documents:8099"]) {
      expect(() => loadDocumentsEnv({ url }, { production: false })).toThrow("DOCUMENTS_URL")
    }
  })
})
