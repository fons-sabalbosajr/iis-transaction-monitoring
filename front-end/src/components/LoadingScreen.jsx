import emblogo from '../assets/emblogo.svg';

export default function LoadingScreen() {
  return (
    <div className="loading-screen loading-corp">
      <div className="loading-corp-inner">
        <div className="loading-corp-logo-wrap">
          <img src={emblogo} alt="EMBR3 Logo" className="loading-corp-logo" />
          <div className="loading-corp-ring loading-corp-ring-1" />
          <div className="loading-corp-ring loading-corp-ring-2" />
        </div>

        <div className="loading-corp-brand">
          <strong>DENR-EMB Region III</strong>
          <span>IIS Monitoring System</span>
        </div>

        <div className="loading-corp-dots" aria-label="Loading">
          <span /><span /><span />
        </div>

        <div className="loading-corp-tagline">Initializing secure session&hellip;</div>
      </div>
    </div>
  );
}
