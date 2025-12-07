# 🛢️ Oil Change Reminder App - Feature Introduction

A comprehensive vehicle maintenance tracking application that helps you stay on top of your car's service schedule.

## Key Features

### 1. Dashboard Overview
![Dashboard](screenshots/dashboard_with_demo_car_1764915958809.png)

The main dashboard provides a quick overview of all your vehicles and their maintenance status. Each vehicle card displays:
- Vehicle nickname, model, and year
- Current maintenance reminders with due dates
- Visual indicators for overdue maintenance
- Quick access to vehicle settings

### 2. Easy Vehicle Management
![Add Vehicle Form](screenshots/add_vehicle_form_1764915938258.png)

Adding a new vehicle is simple and straightforward:
- Enter vehicle nickname for easy identification
- Add model and year information
- Set custom maintenance intervals (km and days)
- Configure reminder preferences

### 3. Detailed Vehicle Tracking
![Vehicle Details](screenshots/vehicle_details_demo_car_1764916968191.png)

Each vehicle has its own dedicated page showing:
- Complete maintenance history
- Upcoming service reminders
- Quick actions to add new records
- Access to vehicle-specific settings

### 4. Maintenance Record Management
![Add Record Form](screenshots/add_record_form_1764915978317.png)

Log maintenance activities with detailed information:
- Date and odometer reading
- Select reminder type (oil change, tire rotation, etc.)
- Add notes for future reference
- Automatic calculation of next service date

### 5. Customizable Reminder Types
![Reminder Types](screenshots/reminder_types_page_1764916022924.png)

Manage different types of maintenance reminders:
- Pre-configured common reminders (oil change, tire rotation, etc.)
- Create custom reminder types with icons
- Set specific intervals for each reminder type
- Edit or delete reminder types as needed

### 6. Data Export & Backup
![Export Data](screenshots/export_data_page_1764916063406.png)

Keep your data safe and portable:
- Export all data to JSON format
- Import data from previous exports
- Easy backup and restore functionality
- Transfer data between devices

## Additional Features

- **Cloud Sync**: Sign in with Google to sync data across devices
- **Local-First**: Works offline with IndexedDB storage
- **Push Notifications**: Get reminded when maintenance is due (cloud sync required)
- **Responsive Design**: Works on desktop and mobile devices
- **Dark Mode Support**: Easy on the eyes in any lighting condition

## Getting Started

1. Add your first vehicle using the "+ Add Vehicle" button
2. Log your initial maintenance record
3. The app will automatically calculate when your next service is due
4. Receive reminders when maintenance is approaching or overdue

---

*All screenshots captured from the live application running on localhost:5173*
