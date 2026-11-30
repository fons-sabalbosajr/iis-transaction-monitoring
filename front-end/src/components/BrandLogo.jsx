import emblogo from '../assets/emblogo.svg';
import { HolidayLogo } from './holiday/HolidayDecor.jsx';

// `holiday` puts a Santa hat on the logo (the sider, in the Christmas season).
export default function BrandLogo({ compact = false, holiday = false }) {
  return (
    <div className={compact ? 'brand brand-compact' : 'brand'}>
      <HolidayLogo on={holiday}>
        <img src={emblogo} alt="EMBR3 IIS Monitoring System" className="brand-logo" />
      </HolidayLogo>
      {!compact && (
        <div className="brand-text">
          <strong>DENR-EMBR3</strong>
          <span>IIS Monitoring System</span>
        </div>
      )}
    </div>
  );
}
