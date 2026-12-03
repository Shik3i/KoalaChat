using System;
using System.IO;
using System.Net;
using System.Net.Sockets;

internal static class WhisperSandboxProbe
{
    private static int Main(string[] args)
    {
        int port = Int32.Parse(File.ReadAllText(args[1]));
        string outside = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "private-test-sentinel.txt");
        try { File.ReadAllText(outside); return 2; }
        catch (UnauthorizedAccessException) { }
        using (var socket = new TcpClient())
        {
            try
            {
                var connection = socket.BeginConnect(IPAddress.Loopback, port, null, null);
                if (connection.AsyncWaitHandle.WaitOne(3000))
                {
                    socket.EndConnect(connection);
                    return 3;
                }
            }
            catch (SocketException error)
            {
                if (error.SocketErrorCode != SocketError.AccessDenied) return 4;
            }
        }
        Console.WriteLine("AppContainer denied access to the private file and local TCP listener");
        return 0;
    }
}
