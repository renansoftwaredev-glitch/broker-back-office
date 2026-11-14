// Which Grants.gov backend the sync uses (decision D4): Simpler.Grants.gov when SIMPLER_GRANTS_API_KEY is set, else the keyless legacy API.
import type { CloseDefault, GrantsGovBackend } from "./normalized";
import { legacyBackend } from "./grants-gov-legacy";
import { simplerBackend } from "./grants-gov-simpler";

/** `closeDefault` is grant_sources.default_close_* for grants_gov (null when it states none); both backends get the same one (ruling T15-f). */
export function grantsGovBackend(env: Readonly<Record<string, string | undefined>> = process.env, opts: { fetchImpl?: typeof fetch; closeDefault?: CloseDefault } = {}): GrantsGovBackend {
  const key = env.SIMPLER_GRANTS_API_KEY?.trim();
  return key ? simplerBackend(key, opts) : legacyBackend(opts);
}
