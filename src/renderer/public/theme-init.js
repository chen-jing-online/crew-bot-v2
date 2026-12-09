try {
  let appearance = localStorage.getItem("crewbot.web.appearance");
  if (appearance === "system" || !appearance) {
    appearance = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  if (appearance === "light" || appearance === "dark") {
    document.documentElement.dataset.crewbotColorScheme = appearance;
  }
} catch (_error) {}
