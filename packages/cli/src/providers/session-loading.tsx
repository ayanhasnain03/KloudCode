import { createContext, useContext } from "react";

export const SessionLoadingContext = createContext(false);

export function useSessionLoading(): boolean {
  return useContext(SessionLoadingContext);
}
