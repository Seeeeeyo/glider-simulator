# boot.py - runs once at power-up, before USB connects.
# Replaces CircuitPython's default keyboard/mouse with one joystick: 6 axes (16-bit) + 16 buttons.
import usb_cdc
import usb_hid

# A second serial port, used by the PC to send airspeed and trim for the stick force feel.
usb_cdc.enable(console=True, data=True)

JOYSTICK_DESCRIPTOR = bytes((
    0x05, 0x01,        # Usage Page (Generic Desktop)
    0x09, 0x04,        # Usage (Joystick)
    0xA1, 0x01,        # Collection (Application)
    0x85, 0x04,        #   Report ID (4)
    0x09, 0x30,        #   Usage (X)   roll
    0x09, 0x31,        #   Usage (Y)   pitch
    0x09, 0x32,        #   Usage (Z)   rudder
    0x09, 0x33,        #   Usage (Rx)  airbrake
    0x09, 0x34,        #   Usage (Ry)  wheel brake
    0x09, 0x35,        #   Usage (Rz)  spare
    0x16, 0x01, 0x80,  #   Logical Minimum (-32767)
    0x26, 0xFF, 0x7F,  #   Logical Maximum (32767)
    0x75, 0x10,        #   Report Size (16)
    0x95, 0x06,        #   Report Count (6)
    0x81, 0x02,        #   Input (Data, Variable, Absolute)
    0x05, 0x09,        #   Usage Page (Button)
    0x19, 0x01,        #   Usage Minimum (1)
    0x29, 0x10,        #   Usage Maximum (16)
    0x15, 0x00,        #   Logical Minimum (0)
    0x25, 0x01,        #   Logical Maximum (1)
    0x75, 0x01,        #   Report Size (1)
    0x95, 0x10,        #   Report Count (16)
    0x81, 0x02,        #   Input (Data, Variable, Absolute)
    0xC0,              # End Collection
))

joystick = usb_hid.Device(
    report_descriptor=JOYSTICK_DESCRIPTOR,
    usage_page=0x01, usage=0x04,
    report_ids=(4,), in_report_lengths=(14,), out_report_lengths=(0,),
)
usb_hid.enable((joystick,))
