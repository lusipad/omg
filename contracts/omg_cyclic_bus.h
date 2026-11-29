/*
 * omg_cyclic_bus.h — Gouyuan (构元) Virtual Plant Cyclic Co-Simulation C/C++ ABI
 *
 * Zero-dependency C99 / C++20 POD process image contract bridging external
 * deterministic controllers (C++ PLCopen Motion Control, CNC NCK interpolators,
 * SIL/HIL EtherCAT adapters) with Gouyuan's Modelica & MuJoCo physical plant.
 *
 * Alignment & Endianness:
 * - Little-endian IEEE-754 (native to wasm32, x86_64, aarch64).
 * - Every struct is naturally 8-byte aligned with explicit reserved padding;
 *   static assertions guarantee byte-for-byte parity with contracts/cyclic-bus.ts.
 */

#ifndef OMG_CYCLIC_BUS_H_
#define OMG_CYCLIC_BUS_H_

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define OMG_CYCLIC_BUS_MAGIC   0x47594342u /* "GYCB" */
#define OMG_CYCLIC_BUS_VERSION 1u
#define OMG_MAX_CYCLIC_AXES    16u

/* CiA 402 (IEC 61800-7-201) Controlword (0x6040) bits */
#define OMG_CW_SWITCH_ON        (1u << 0)
#define OMG_CW_ENABLE_VOLTAGE   (1u << 1)
#define OMG_CW_QUICK_STOP       (1u << 2) /* Low-active per CiA 402: 1 = normal, 0 = quick stop */
#define OMG_CW_ENABLE_OPERATION (1u << 3)
#define OMG_CW_HALT             (1u << 8)
#define OMG_CW_FAULT_RESET      (1u << 7)

/* Common CiA 402 Controlword commands */
#define OMG_CW_CMD_SHUTDOWN         0x0006u
#define OMG_CW_CMD_SWITCH_ON        0x0007u
#define OMG_CW_CMD_ENABLE_OPERATION 0x000Fu
#define OMG_CW_CMD_QUICK_STOP       0x0002u
#define OMG_CW_CMD_DISABLE_VOLTAGE  0x0000u

/* CiA 402 Statusword (0x6041) bits */
#define OMG_SW_READY_TO_SWITCH_ON    (1u << 0)
#define OMG_SW_SWITCHED_ON           (1u << 1)
#define OMG_SW_OPERATION_ENABLED     (1u << 2)
#define OMG_SW_FAULT                 (1u << 3)
#define OMG_SW_VOLTAGE_ENABLED       (1u << 4)
#define OMG_SW_QUICK_STOP            (1u << 5) /* 1 = not in quick stop */
#define OMG_SW_SWITCH_ON_DISABLED    (1u << 6)
#define OMG_SW_WARNING               (1u << 7)
#define OMG_SW_TARGET_REACHED        (1u << 10)
#define OMG_SW_INTERNAL_LIMIT_ACTIVE (1u << 11)
#define OMG_SW_FOLLOWING_ERROR       (1u << 13)

/* CiA 402 Modes of Operation (0x6060) */
typedef enum OmgOperationMode {
    OMG_OP_MODE_DISABLED = 0,
    OMG_OP_MODE_HM       = 6,  /* Homing mode */
    OMG_OP_MODE_CSP      = 8,  /* Cyclic Synchronous Position (PLCopen / CNC primary) */
    OMG_OP_MODE_CSV      = 9,  /* Cyclic Synchronous Velocity */
    OMG_OP_MODE_CST      = 10  /* Cyclic Synchronous Torque */
} OmgOperationMode;

/* CiA 402 Touch Probe Function (0x60B8) & Status (0x60B9) */
#define OMG_TP_ENABLE_PROBE1       (1u << 0)
#define OMG_TP_CONTINUOUS_TRIGGER  (1u << 1) /* 0 = single-shot, 1 = continuous */
#define OMG_TP_POS_EDGE_ENABLE     (1u << 4)
#define OMG_TP_NEG_EDGE_ENABLE     (1u << 5)

#define OMG_TP_STATUS_ENABLED      (1u << 0)
#define OMG_TP_STATUS_POS_LATCHED  (1u << 1)
#define OMG_TP_STATUS_NEG_LATCHED  (1u << 2)

/* Drive Fault Codes (0x603F) */
#define OMG_ERR_NONE               0x0000u
#define OMG_ERR_OVER_CURRENT       0x2310u
#define OMG_ERR_BRAKE_INTERLOCK    0x7121u
#define OMG_ERR_FOLLOWING_ERROR    0x8611u
#define OMG_ERR_POSITIVE_OVERTRAVEL 0x8612u
#define OMG_ERR_NEGATIVE_OVERTRAVEL 0x8613u

/* CNC <-> PLCopen M/S/T Auxiliary Function Handshake Slot (8 bytes) */
typedef struct OmgMstHandshake {
    uint16_t m_code;       /* Active M-code issued by CNC (e.g. 6 for M06), 0 = idle */
    uint16_t t_code;       /* Selected tool number Txx */
    uint8_t  cnc_strobe;   /* Incremented/toggled by CNC when requesting M/T execution */
    uint8_t  plc_ack;      /* Matched to cnc_strobe by PLCopen PMC once action completes */
    uint16_t flags;        /* Bit 0: spindle_at_speed, Bit 1: feed_hold, Bit 2: estop */
} OmgMstHandshake;

/* Controller -> Plant Cyclic Axis Command (RxPDO, 32 bytes) */
typedef struct OmgAxisRxPdo {
    uint16_t control_word;      /* 0x6040 */
    uint8_t  op_mode;           /* 0x6060 (OmgOperationMode) */
    uint8_t  touch_probe_ctrl;  /* 0x60B8 low byte */
    uint8_t  probe_di_channel;  /* DI bit index [0..63] wired as high-speed touch probe source */
    uint8_t  reserved[3];
    double   target_pos;        /* 0x607A engineering units (mm or deg) */
    double   vel_ff;            /* 0x60B1 velocity feedforward (mm/s or deg/s) */
    double   torque_ff;         /* 0x60B2 motor torque feedforward (N*m) */
} OmgAxisRxPdo;

/* Plant -> Controller Cyclic Axis Feedback (TxPDO, 48 bytes) */
typedef struct OmgAxisTxPdo {
    uint16_t status_word;        /* 0x6041 */
    uint16_t error_code;         /* 0x603F */
    uint16_t touch_probe_status; /* 0x60B9 */
    uint16_t latch_count;        /* Monotonic counter of probe latch events */
    double   actual_pos;         /* 0x6064 actual axis position (mm or deg) */
    double   actual_vel;         /* 0x606C actual axis velocity (mm/s or deg/s) */
    double   actual_torque;      /* 0x6077 actual motor electromagnetic torque (N*m) */
    double   following_error;    /* 0x60F4 (actual_pos - demand_pos) */
    double   touch_probe_pos;    /* 0x60BA sub-cycle interpolated latched position */
} OmgAxisTxPdo;

/* Full Deterministic Cyclic Process Image (1344 bytes) */
typedef struct OmgProcessImage {
    uint32_t        magic;                        /* Byte 0: OMG_CYCLIC_BUS_MAGIC */
    uint16_t        version;                      /* Byte 4: OMG_CYCLIC_BUS_VERSION */
    uint16_t        axis_count;                   /* Byte 6: Active axes [1..16] */
    uint64_t        cycle_index;                  /* Byte 8: Monotonic cycle counter */
    double          sim_time_s;                   /* Byte 16: Plant simulation time (s) */
    double          cycle_period_s;               /* Byte 24: Communication period (e.g. 0.001s) */
    uint64_t        di_bits;                      /* Byte 32: 64 filtered digital inputs (Plant -> PLC) */
    uint64_t        do_bits;                      /* Byte 40: 64 digital outputs (PLC -> Plant) */
    OmgMstHandshake mst;                          /* Byte 48: CNC <-> PLCopen auxiliary handshake */
    uint64_t        reserved_header;              /* Byte 56: Reserved (0) */
    OmgAxisTxPdo    tx_axes[OMG_MAX_CYCLIC_AXES]; /* Byte 64..831:  16 * 48 = 768 bytes */
    OmgAxisRxPdo    rx_axes[OMG_MAX_CYCLIC_AXES]; /* Byte 832..1343: 16 * 32 = 512 bytes */
} OmgProcessImage;

#if defined(__cplusplus)
static_assert(sizeof(OmgMstHandshake) == 8, "OmgMstHandshake must be 8 bytes");
static_assert(sizeof(OmgAxisRxPdo) == 32, "OmgAxisRxPdo must be 32 bytes");
static_assert(sizeof(OmgAxisTxPdo) == 48, "OmgAxisTxPdo must be 48 bytes");
static_assert(sizeof(OmgProcessImage) == 1344, "OmgProcessImage must be 1344 bytes");
#elif defined(__STDC_VERSION__) && __STDC_VERSION__ >= 201112L
_Static_assert(sizeof(OmgMstHandshake) == 8, "OmgMstHandshake must be 8 bytes");
_Static_assert(sizeof(OmgAxisRxPdo) == 32, "OmgAxisRxPdo must be 32 bytes");
_Static_assert(sizeof(OmgAxisTxPdo) == 48, "OmgAxisTxPdo must be 48 bytes");
_Static_assert(sizeof(OmgProcessImage) == 1344, "OmgProcessImage must be 1344 bytes");
#endif

/*
 * Standard WASM / Shared-Library Entrypoints for Pluggable Controllers:
 *
 *   OmgProcessImage* omg_controller_process_image(void);
 *   void omg_controller_init(uint32_t axis_count, double cycle_period_s);
 *   void omg_controller_tick(void);
 */

#ifdef __cplusplus
}
#endif

#endif /* OMG_CYCLIC_BUS_H_ */
