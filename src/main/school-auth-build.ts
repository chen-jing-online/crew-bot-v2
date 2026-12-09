// The account service of the school beta build. The build names it with `SCHOOL_AUTH_API_URL`
// (`electron.vite.config.ts` writes it in as `__SCHOOL_AUTH_API_URL__`); a build made without it
// signs in with the local account, as before. An `CREWBOT_AUTH_API_URL` set when the app starts
// wins, so a developer can still point a build at another service.

declare const __SCHOOL_AUTH_API_URL__: string | undefined;

/** The address the build was made with, or an empty string. */
export function builtSchoolAuthApiUrl(): string {
  return typeof __SCHOOL_AUTH_API_URL__ === "string" ? __SCHOOL_AUTH_API_URL__.trim() : "";
}

/** Names the built account service for the rest of main, which reads `CREWBOT_AUTH_API_URL`. */
export function applyBuiltSchoolAuthApiUrl(
  env: NodeJS.ProcessEnv = process.env,
  built = builtSchoolAuthApiUrl(),
): void {
  if (built && !env.CREWBOT_AUTH_API_URL?.trim()) env.CREWBOT_AUTH_API_URL = built;
}
