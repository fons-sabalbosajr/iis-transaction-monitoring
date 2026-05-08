import emblogo from '../assets/emblogo.svg';

export default function BrandLogo({ compact = false }) {
  return (
    <div className={compact ? 'brand brand-compact' : 'brand'}>
      <img src={emblogo} alt="EMBR3 IIS Monitoring System" className="brand-logo" />
      {!compact && (
        <div className="brand-text">
          <strong>DENR-EMBR3</strong>
          <span>IIS Monitoring System</span>
        </div>
      )}
    </div>
  );
}
