import { FormEvent, useState } from 'react';
import toast from 'react-hot-toast';
import { formatOdometerReading } from '../services/maintenance';
import { Vehicle } from '../types';

type OdometerUpdate = Pick<Vehicle, 'currentOdometer' | 'currentOdometerUpdatedAt'>;

interface OdometerEditorProps {
  vehicleId: string;
  vehicleName: string;
  odometer: number;
  onUpdate: (vehicleId: string, updates: OdometerUpdate) => Promise<void>;
  variant: 'quick' | 'inline';
  showLabel?: boolean;
}

export default function OdometerEditor({
  vehicleId,
  vehicleName,
  odometer,
  onUpdate,
  variant,
  showLabel = false,
}: OdometerEditorProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [tempOdometer, setTempOdometer] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const nextOdometer = parseInt(tempOdometer, 10);
    if (isNaN(nextOdometer) || nextOdometer < 0) {
      toast.error('Please enter a valid odometer reading');
      return;
    }

    try {
      await onUpdate(vehicleId, {
        currentOdometer: nextOdometer,
        currentOdometerUpdatedAt: new Date(),
      });
      toast.success('Odometer updated!');
      setIsEditing(false);
    } catch (error) {
      console.error('Failed to update odometer:', error);
      toast.error('Failed to update odometer');
    }
  };

  const handleStartEditing = () => {
    setIsEditing(true);
    setTempOdometer(odometer > 0 ? odometer.toString() : '');
  };

  if (isEditing) {
    return (
      <form className={`odo-${variant}-form`} onSubmit={handleSubmit}>
        <input
          type="number"
          className={`odo-${variant}-input`}
          value={tempOdometer}
          onChange={(event) => setTempOdometer(event.target.value)}
          placeholder="New odometer"
          autoFocus
          aria-label="New odometer reading"
        />
        <button type="submit" className={`odo-${variant}-save-btn`}>
          ✓
        </button>
        <button
          type="button"
          className={`odo-${variant}-cancel-btn`}
          onClick={() => setIsEditing(false)}
        >
          ✕
        </button>
      </form>
    );
  }

  return (
    <div className={`odo-${variant}-display`}>
      {showLabel && <span className="odo-label">Odometer: </span>}
      <span className={showLabel ? 'odo-value' : undefined}>{formatOdometerReading(odometer)}</span>
      <button
        className={`odo-${variant}-edit-btn`}
        onClick={handleStartEditing}
        title="Update Odometer"
        aria-label={`Update Odometer for ${vehicleName}`}
      >
        ✏️
      </button>
    </div>
  );
}
