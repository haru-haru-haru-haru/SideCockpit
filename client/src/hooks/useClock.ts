import { useEffect, useState } from 'react';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export function useClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const timeText = `${hours}:${minutes}`;
  const timeWithSeconds = `${hours}:${minutes}:${seconds}`;
  const dateText = `${now.getMonth() + 1}月${now.getDate()}日（${WEEKDAYS[now.getDay()]}）`;

  return { timeText, timeWithSeconds, dateText };
}
