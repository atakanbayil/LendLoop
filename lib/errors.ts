export function friendlyError(error: unknown): string {
  const data = (error as { data?: { code?: string; message?: string } })?.data;
  if (data?.code === "CONFLICT") {
    return data.message ?? "Those dates overlap an approved loan";
  }
  if (data?.code === "INVALID_STATE") {
    return data.message ?? "This request has already changed; refresh";
  }
  if (data?.code === "FORBIDDEN") return "You can't do that";
  if (data?.code === "INVALID_INPUT") {
    return data.message ?? "Check the form and try again";
  }
  if (data?.code === "NOT_FOUND") return "That could not be found";
  return "Something went wrong. Try again.";
}
