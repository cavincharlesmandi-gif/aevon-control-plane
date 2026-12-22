/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: ["192.168.56.1", "localhost"],
  images: {
    unoptimized: true,
  },
}

export default nextConfig
