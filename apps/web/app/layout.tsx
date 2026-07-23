import type { Metadata } from "next";
import type { JSX, ReactNode } from "react";

import "./styles.css";

export const metadata: Metadata = {
  title: "OmniCommerce AI",
  description: "OmniCommerce AI engineering foundation"
};

export default function RootLayout({
  children
}: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
