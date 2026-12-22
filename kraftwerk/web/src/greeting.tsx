import { t } from "./i18n";

/** A line to start on, another one each day. */
const LINES = [
  t("What do you want to get done today?"),
  t("One good sentence is enough to start."),
  t("Start small. The rest follows."),
  t("Your agents are ready when you are."),
  t("What would make today a good day?"),
  t("Hand over the tedious part and keep the interesting one."),
  t("Pick one thing and bring it to the end."),
];

/** Home's opening, over the composer: a greeting by the time of day and the day's line. */
export function Greeting() {
  const now = new Date();
  const h = now.getHours();
  const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);
  return (
    // greeting: the tests find it by it.
    <div className="greeting flex flex-col items-center gap-1.5 pt-[clamp(20px,8vh,88px)] pb-1 text-center">
      <h3 className="m-0 text-[30px] leading-tight font-[750] tracking-[-0.02em] text-balance text-fg phone:text-[25px]">{h >= 5 && h < 12 ? t("Good morning") : h >= 12 && h < 18 ? t("Good afternoon") : t("Good evening")}</h3>
      <p className="m-0 text-md text-balance text-fg-2">{LINES[day % LINES.length]}</p>
    </div>
  );
}
