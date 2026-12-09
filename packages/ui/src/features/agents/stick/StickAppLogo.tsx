import { AppLogo, type AppLogoProps } from "@crewbot/brand";

/**
 * Application brand mark wrapper shared by sign-in, onboarding, and error states.
 * Delegates directly to `@crewbot/brand`'s interlocked-rings `AppLogo`.
 */
export function StickAppLogo(props: Pick<AppLogoProps, "variant" | "interactive" | "class">) {
  return (
    <AppLogo
      variant={props.variant}
      {...(props.interactive !== undefined ? { interactive: props.interactive } : {})}
      {...(props.class !== undefined ? { class: props.class } : {})}
    />
  );
}
