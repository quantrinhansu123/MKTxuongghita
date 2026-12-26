'use client';

import { useEffect, useState } from 'react';
import { APP_BRAND } from '@/lib/app-brand';

const LOADING_MESSAGES = [
  'Đang kết nối kênh bán hàng…',
  'Đồng bộ lead và bình luận…',
  'Chuẩn bị bảng điều khiển…',
  'Tải dữ liệu gần xong…',
];

export function SaasLoading({ leaving = false }: { leaving?: boolean }) {
  const [index, setIndex] = useState(0);
  const [text, setText] = useState('');

  useEffect(() => {
    const message = LOADING_MESSAGES[index % LOADING_MESSAGES.length];
    let i = 0;
    setText('');

    const typing = setInterval(() => {
      i += 1;
      setText(message.slice(0, i));
      if (i >= message.length) {
        clearInterval(typing);
        setTimeout(() => setIndex((value) => value + 1), 650);
      }
    }, 38);

    return () => clearInterval(typing);
  }, [index]);

  return (
    <div
      className={`saas-loading ${leaving ? 'leaving' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="Đang tải dữ liệu"
    >
      <div className="saas-loading-inner">
        <div className="saas-loading-logo">
          <img src={APP_BRAND.logo} alt={APP_BRAND.name} />
        </div>
        <div className="saas-loading-text">
          <span>{text}</span>
          <span className="saas-loading-caret" aria-hidden="true" />
        </div>
        <div className="saas-loading-bar" aria-hidden="true">
          <span />
        </div>
      </div>
    </div>
  );
}
