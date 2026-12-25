import { FormEvent, useState } from 'react';
import toast from 'react-hot-toast';
import { useFormatDistance } from '../hooks/useFormatDistance';
import { Vehicle } from '../types';
import { Button } from './ui';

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
  const [initialDisplayValue, setInitialDisplayValue] = useState('');
  const { formatDistance, toStorage, toDisplay } = useFormatDistance();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const nextOdometer = parseInt(tempOdometer, 10);
    if (isNaN(nextOdometer) || nextOdometer < 0) {
      toast.error('Please enter a valid odometer reading');
      return;
    }

    // Skip write if displayed value is unchanged to avoid rounding drift
    if (tempOdometer === initialDisplayValue) {
      setIsEditing(false);
      return;
    }

    try {
      await onUpdate(vehicleId, {
        currentOdometer: Math.round(toStorage(nextOdometer)),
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
    const displayValue = odometer > 0 ? Math.round(toDisplay(odometer)).toString() : '';
    setIsEditing(true);
    setTempOdometer(displayValue);
    setInitialDisplayValue(displayValue);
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
        <Button
          type="submit"
          variant="primary"
          size="sm"
          className={`odo-${variant}-save-btn`}
          aria-label="Save odometer reading"
        >
          ✓
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className={`odo-${variant}-cancel-btn`}
          onClick={() => setIsEditing(false)}
          aria-label="Cancel odometer edit"
        >
          ✕
        </Button>
      </form>
    );
  }

  return (
    <div className={`odo-${variant}-display`}>
      {showLabel && <span className="odo-label">Odometer: </span>}
      <span className={showLabel ? 'odo-value' : undefined}>{formatDistance(odometer)}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={`odo-${variant}-edit-btn`}
        onClick={handleStartEditing}
        title="Update Odometer"
        aria-label={`Update Odometer for ${vehicleName}`}
      >
        ✏️
      </Button>
    </div>
  );
}
