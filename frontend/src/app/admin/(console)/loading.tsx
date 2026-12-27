export default function AdminLoading() {
  return (
    <div className="adm-stack" aria-busy="true" aria-label="Memuat halaman admin">
      <div>
        <div className="adm-skel adm-skel-title" />
        <div className="adm-skel adm-skel-sub" />
      </div>
      <div className="adm-grid">
        <div className="adm-card"><div className="adm-skel adm-skel-line" /><div className="adm-skel adm-skel-kpi" /><div className="adm-skel adm-skel-line short" /></div>
        <div className="adm-card"><div className="adm-skel adm-skel-line" /><div className="adm-skel adm-skel-kpi" /><div className="adm-skel adm-skel-line short" /></div>
        <div className="adm-card"><div className="adm-skel adm-skel-line" /><div className="adm-skel adm-skel-kpi" /><div className="adm-skel adm-skel-line short" /></div>
      </div>
      <div className="adm-card">
        <div className="adm-skel adm-skel-line short" />
        <div className="adm-skel adm-skel-row" />
        <div className="adm-skel adm-skel-row" />
        <div className="adm-skel adm-skel-row" />
      </div>
    </div>
  );
}
