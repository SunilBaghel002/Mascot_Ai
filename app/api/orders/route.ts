import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { createOrder } from "@/lib/services/createOrder";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid order" }, { status: 400 });
  return createOrder(body);
}

export async function GET(_request: NextRequest) {
  try {
    const orders = await prisma.order.findMany({
      orderBy: { placedAt: "desc" },
      include: {
        items: {
          include: { addOns: true },
        },
        assignedStaff: {
          select: { name: true, role: true }
        }
      },
    });

    return NextResponse.json(orders);
  } catch (error) {
    console.error("Error fetching orders:", error);
    return NextResponse.json(
      { error: "Failed to fetch orders" },
      { status: 500 }
    );
  }
}
