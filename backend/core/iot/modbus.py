"""Modbus, чтение holding-регистров функцией 03. Старшее слово идёт первым."""

import asyncio
import os
import struct
import tty
from crccheck.crc import Crc16Modbus
import serial

FORMATS = {"u16": ">H", "i16": ">h", "f32": ">f", "i32": ">i"}


def frame(data):
    return data + struct.pack("<H", Crc16Modbus.calc(data))


def request(addr):
    unit, reg, kind = addr.split(":")
    fmt = FORMATS[kind]
    return struct.pack(">BBHH", int(unit), 3, int(reg), struct.calcsize(fmt) // 2), fmt


def decode(data, unit, fmt):
    if data[:3] != bytes([unit, 3, struct.calcsize(fmt)]):
        raise ValueError("Регистры недоступны")
    return struct.unpack(fmt, data[3:])[0]


def reply(req, registers):
    unit, op, start, n = struct.unpack(">BBHH", req)
    v = registers.get(start)
    if op != 3 or n != 2 or v is None:
        return bytes([unit, 0x83, 2])
    return bytes([unit, 3, 4]) + struct.pack(">f", v)


async def server(reader, writer, values):
    try:
        header = await asyncio.wait_for(reader.readexactly(6), 3)
        tx, protocol, length = struct.unpack(">HHH", header)
        if length != 6 or protocol:
            return
        data = reply(await asyncio.wait_for(reader.readexactly(length), 3), values)
        writer.write(struct.pack(">HHH", tx, 0, len(data)) + data)
        await writer.drain()
    except (OSError, TimeoutError, asyncio.IncompleteReadError):
        pass
    finally:
        writer.close()


async def tcp(host, port, address):
    req, fmt = request(address)
    reader, writer = await asyncio.open_connection(host, port)
    try:
        writer.write(struct.pack(">HHH", 1, 0, len(req)) + req)
        await writer.drain()
        tx, proto, n = struct.unpack(">HHH", await reader.readexactly(6))
        if proto or tx != 1 or not 3 <= n <= 7:
            raise ValueError("Ответ Modbus")
        return decode(await reader.readexactly(n), req[0], fmt)
    finally:
        writer.close()


def rtu(port, address):
    req, fmt = request(address)
    with serial.Serial(port, baudrate=9600, timeout=0.8, write_timeout=0.8) as device:
        device.write(frame(req))
        head = device.read(3)
        if len(head) != 3:
            raise TimeoutError()
        if not head[1] & 128 and head[2] > 4:
            raise ValueError("Ответ RTU")
        packet = head + device.read(2 if head[1] & 128 else head[2] + 2)
        if frame(packet[:-2]) != packet:
            raise ValueError("CRC")
        return decode(packet[:-2], req[0], fmt)


def virtual_port(values):
    master, slave = os.openpty()
    tty.setraw(slave)
    buf = bytearray()

    def receive():
        buf.extend(os.read(master, 256))
        while len(buf) >= 8:
            pkt = bytes(buf[:8])
            del buf[:8]
            if frame(pkt[:-2]) == pkt:
                os.write(master, frame(reply(pkt[:-2], values)))

    asyncio.get_running_loop().add_reader(master, receive)
    return os.ttyname(slave)
