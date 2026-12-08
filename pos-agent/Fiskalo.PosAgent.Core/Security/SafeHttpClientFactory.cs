using System.Net;

namespace Fiskalo.PosAgent.Core.Security;

/// <summary>
/// Creates outbound clients that never forward a request to an unvalidated
/// redirect target. This is important for requests carrying Supabase or ATK
/// credentials and signed fiscal data.
/// </summary>
public static class SafeHttpClientFactory
{
    public static SocketsHttpHandler CreateHandler() => new()
    {
        AllowAutoRedirect = false,
        UseCookies = false
    };

    public static HttpClient Create(TimeSpan timeout)
    {
        if (timeout <= TimeSpan.Zero && timeout != Timeout.InfiniteTimeSpan)
            throw new ArgumentOutOfRangeException(nameof(timeout));

        return new HttpClient(CreateHandler(), disposeHandler: true)
        {
            Timeout = timeout
        };
    }
}
