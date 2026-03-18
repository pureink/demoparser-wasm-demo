import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CS2 高光时刻解析器",
  description: "上传 CS2 Demo 文件，自动检测三杀、四杀、五杀等精彩时刻",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
