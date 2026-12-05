export function Header({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="top">
      <div className="top-bar">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo" src="/logo.svg" alt="Petung" width={85} height={28} />
        <span className="brand-chip">Nasi Padang Pergaulan</span>
      </div>
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
    </header>
  );
}
