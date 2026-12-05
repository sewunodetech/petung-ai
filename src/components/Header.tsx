export function Header({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="top">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <span className="brand-chip">Nasi Padang Pergaulan</span>
    </header>
  );
}
