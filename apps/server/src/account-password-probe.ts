/**
 * Constant-work password probe for the account store (#94).
 *
 * An unknown email must cost the same bcrypt compare as a known one, or the
 * response time confirms which addresses exist. Kept apart from
 * `account-store.ts` so the store stays within the file-length budget.
 */
import type { AccountUser } from "./account-store-file"

/**
 * A valid cost-12 digest of a value no login can supply. Only an empty store
 * reaches it: with any account the unknown-email probe compares against a real
 * stored digest so the work matches the deployment's own bcrypt cost.
 */
const DUMMY_PASSWORD_HASH = "$2b$12$ubvFH5W4NlOriDToy77JJOZVhykC1B1/x37xd696N15uw7DnfZrPW"

/** bcrypt cost field of a validated `$2x$NN$…` digest. */
function bcryptCost(hash: string): number {
  return Number.parseInt(hash.split("$")[2] ?? "", 10) || 0
}

/**
 * The most expensive stored digest. An unknown-email compare must not be
 * cheaper than the priciest account in a store that mixes costs (an imported
 * low-cost hash beside a production one), or the probe would stand out.
 */
export function strongestPasswordHash(users: readonly AccountUser[]): string {
  let strongest: string | undefined
  for (const user of users) {
    if (!strongest || bcryptCost(user.passwordHash) > bcryptCost(strongest)) {
      strongest = user.passwordHash
    }
  }
  return strongest ?? DUMMY_PASSWORD_HASH
}
