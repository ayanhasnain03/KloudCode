import type { ReactNode } from "react";

export type DialogConfig = {
  title: string;
  description?: string;
  children: ReactNode;
  hints?: string;
  
  width?: number;
  
  onDismiss?: () => void;
}
