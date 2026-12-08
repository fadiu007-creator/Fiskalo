using System.Net;
using System.Net.Sockets;
using System.Text;
using Fiskalo.PosAgent.Core.Security;
using Xunit;

namespace Fiskalo.PosAgent.Tests;

public sealed class SafeHttpClientFactoryTests
{
    [Fact]
    public async Task ClientReturnsRedirectResponseWithoutFollowingTarget()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var endpoint = (IPEndPoint)listener.LocalEndpoint;

        var server = Task.Run(async () =>
        {
            using var accepted = await listener.AcceptTcpClientAsync();
            await using var stream = accepted.GetStream();
            using var reader = new StreamReader(stream, Encoding.ASCII, leaveOpen: true);

            string? line;
            do
            {
                line = await reader.ReadLineAsync();
            }
            while (!string.IsNullOrEmpty(line));

            var response = Encoding.ASCII.GetBytes(
                "HTTP/1.1 302 Found\r\n" +
                "Location: /redirect-target\r\n" +
                "Content-Length: 0\r\n" +
                "Connection: close\r\n\r\n");
            await stream.WriteAsync(response);
            await stream.FlushAsync();
        });

        using var client = SafeHttpClientFactory.Create(TimeSpan.FromSeconds(5));
        using var result = await client.GetAsync($"http://127.0.0.1:{endpoint.Port}/start");

        Assert.Equal(HttpStatusCode.Found, result.StatusCode);
        await server.WaitAsync(TimeSpan.FromSeconds(5));
    }

    [Fact]
    public void FactoryRejectsNonPositiveTimeouts()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() =>
            SafeHttpClientFactory.Create(TimeSpan.Zero));
        Assert.Throws<ArgumentOutOfRangeException>(() =>
            SafeHttpClientFactory.Create(TimeSpan.FromMilliseconds(-1)));
    }
}
