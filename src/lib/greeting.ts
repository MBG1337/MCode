import type { GitHubProfile } from "../types/workspace";

export function getTimeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function getDisplayUserName(profile: GitHubProfile | null): string {
  const fullName = profile?.name?.trim();
  if (fullName) return fullName;
  const login = profile?.login?.trim();
  if (login) return login;
  return "User";
}

export function formatGreetingMessage(
  profile: GitHubProfile | null,
  date = new Date()
): string {
  const greeting = getTimeGreeting(date);
  return profile?.name?.trim() || profile?.login?.trim()
    ? `${greeting}, ${getDisplayUserName(profile)}`
    : greeting;
}
