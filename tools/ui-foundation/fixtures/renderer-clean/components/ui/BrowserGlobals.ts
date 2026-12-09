// window.crewbot belongs in the application adapter.
export const documentation = "window.crewbot";
export const viewport = () => window.innerWidth;
export const platformAction = (props: { crewbot: () => void }) => props.crewbot();
