import type { JSX } from "react";

export default function HomePage(): JSX.Element {
  return (
    <main>
      <p className="eyebrow">CW-001 · Repository Bootstrap</p>
      <h1>OmniCommerce AI</h1>
      <p>
        工程基础已就绪。业务功能、食品合规判断、AI 内容生成和 Ozon
        连接将在后续明确任务中实现。
      </p>
      <dl>
        <div>
          <dt>Web</dt>
          <dd>ready</dd>
        </div>
        <div>
          <dt>API</dt>
          <dd>/health/ready</dd>
        </div>
      </dl>
    </main>
  );
}
